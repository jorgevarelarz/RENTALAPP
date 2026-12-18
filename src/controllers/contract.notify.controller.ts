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

export const sendRenewalNotification = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await ensureCanManageContract({ contractId: id, user: req.user as any });
    const contract = await Contract.findById(id);
    if (!contract) return res.status(404).json({ error: 'Contrato no encontrado' });
    if (sentRecently(contract, 'renewalNoticeSent')) {
      return res.status(429).json({ error: 'renewal_notice_too_soon' });
    }
    const landlord = await User.findById(contract.landlord);
    const tenant = await User.findById(contract.tenant);
    const endDateStr = contract.endDate.toISOString().split('T')[0];
    const deliveries = [];
    if (landlord?.email) {
      deliveries.push(await sendContractRenewalNotification(landlord.email, contract.id, endDateStr));
    }
    if (tenant?.email) {
      deliveries.push(await sendContractRenewalNotification(tenant.email, contract.id, endDateStr));
    }
    // Basta con que llegue a una de las partes; si no llega a ninguna, no se graba
    // historial y se puede reintentar enseguida.
    if (!deliveries.includes('sent')) {
      return res.status(502).json({ error: 'renewal_notice_failed' });
    }
    await recordContractHistory(contract.id, 'renewalNoticeSent', 'Notificación de renovación enviada');
    res.json({ message: 'Notificaciones de renovación enviadas' });
  } catch (error: any) {
    sendRouteError(res, error, 'renewal_notice_failed');
  }
};
