import { Request, Response } from 'express';
import { Contract } from '../models/contract.model';
import { User } from '../models/user.model';
import { recordContractHistory } from '../utils/history';
import { sendRentReminderEmail, sendContractRenewalNotification } from '../utils/notification';
import { ensureCanManageContract } from '../utils/contractAccess';
import { sendRouteError } from '../utils/routeError';

/** Cada aviso (recordatorio de renta, aviso de renovación) se puede enviar una vez cada 24 h por contrato. */
export const NOTIFY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Busca en el historial embebido un envío de `action` dentro de la ventana.
 * No es atómico: dos peticiones simultáneas podrían pasar las dos.
 */
function sentRecently(contract: { history?: { ts: Date; action: string }[] }, action: string): boolean {
  const since = Date.now() - NOTIFY_COOLDOWN_MS;
  return (contract.history || []).some(
    (h) => h.action === action && h.ts && new Date(h.ts).getTime() > since,
  );
}

export const sendRentReminder = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await ensureCanManageContract({ contractId: id, user: req.user as any });
    const contract = await Contract.findById(id);
    if (!contract) return res.status(404).json({ error: 'Contrato no encontrado' });
    if (sentRecently(contract, 'rentReminderSent')) {
      return res.status(429).json({ error: 'reminder_too_soon' });
    }
    const tenant = await User.findById(contract.tenant);
    if (!tenant?.email) {
      return res.status(404).json({ error: 'El inquilino no tiene email disponible' });
    }
    // El envío no lanza: devuelve 'failed'/'not_configured'. Sin 'sent' no se graba
    // historial, para no consumir el límite y poder reintentar enseguida.
    const delivery = await sendRentReminderEmail(tenant.email, contract.id, contract.rent);
    if (delivery !== 'sent') {
      return res.status(502).json({ error: 'rent_reminder_failed' });
    }
    await recordContractHistory(contract.id, 'rentReminderSent', 'Recordatorio de renta enviado');
    res.json({ message: 'Recordatorio de renta enviado' });
  } catch (error: any) {
    sendRouteError(res, error, 'rent_reminder_failed');
  }
};

type RenewalRecipient = 'landlord' | 'tenant';
type HistoryEntry = { ts: Date; action: string; payload?: Record<string, unknown> };

/**
 * Partes que ya recibieron el aviso de renovación dentro de la ventana. Cada entrada
 * `renewalNoticeSent` guarda en `payload.recipients` a quién llegó; una entrada sin
 * esa lista (anterior a este cambio) cuenta como enviada a las dos partes.
 */
function renewalRecipientsNotifiedRecently(history: HistoryEntry[] | undefined): Set<RenewalRecipient> {
  const since = Date.now() - NOTIFY_COOLDOWN_MS;
  const done = new Set<RenewalRecipient>();
  for (const h of history || []) {
    if (h.action !== 'renewalNoticeSent' || !h.ts || new Date(h.ts).getTime() <= since) continue;
    const recipients = h.payload?.recipients;
    if (Array.isArray(recipients)) {
      recipients.forEach((r) => done.add(r as RenewalRecipient));
    } else {
      done.add('landlord');
      done.add('tenant');
    }
  }
  return done;
}

export const sendRenewalNotification = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await ensureCanManageContract({ contractId: id, user: req.user as any });
    const contract = await Contract.findById(id);
    if (!contract) return res.status(404).json({ error: 'Contrato no encontrado' });
    const alreadyNotified = renewalRecipientsNotifiedRecently(contract.history as HistoryEntry[]);
    const landlord = await User.findById(contract.landlord);
    const tenant = await User.findById(contract.tenant);
    const parties: { role: RenewalRecipient; email?: string }[] = [
      { role: 'landlord', email: landlord?.email },
      { role: 'tenant', email: tenant?.email },
    ];
    const reachable = parties.filter((p) => p.email);
    // Solo se envía a quien no lo haya recibido en las últimas 24 h, para que un
    // reintento tras un envío parcial no duplique el correo a quien ya le llegó.
    const pending = reachable.filter((p) => !alreadyNotified.has(p.role));
    if (alreadyNotified.size > 0 && pending.length === 0) {
      return res.status(429).json({ error: 'renewal_notice_too_soon' });
    }
    const endDateStr = contract.endDate.toISOString().split('T')[0];
    const sent: RenewalRecipient[] = [];
    const failed: RenewalRecipient[] = [];
    for (const p of pending) {
      const delivery = await sendContractRenewalNotification(p.email as string, contract.id, endDateStr);
      (delivery === 'sent' ? sent : failed).push(p.role);
    }
    // Sin ningún envío no se graba historial y se puede reintentar enseguida.
    if (sent.length === 0) {
      return res.status(502).json({ error: 'renewal_notice_failed' });
    }
    await recordContractHistory(contract.id, 'renewalNoticeSent', {
      message: 'Notificación de renovación enviada',
      recipients: sent,
    });
    if (failed.length > 0) {
      // Envío parcial: se informa y el reintento solo irá a quien falló.
      return res.status(207).json({ error: 'renewal_notice_partial', sent, failed });
    }
    res.json({ message: 'Notificaciones de renovación enviadas' });
  } catch (error: any) {
    sendRouteError(res, error, 'renewal_notice_failed');
  }
};
