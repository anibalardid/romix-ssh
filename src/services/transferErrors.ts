import i18n from "@/i18n";
import { describeError, fromInvokeRejection } from "@/services/backendErrors";
import { useNotificationStore, APP_SOURCE } from "@/stores/notificationStore";

export function notifyTransferError(label: string, error: unknown): void {
  const reason = describeError(fromInvokeRejection(error), i18n.t);
  useNotificationStore.getState().addToast({
    source: APP_SOURCE,
    type: "toast",
    message: `${i18n.t("fileTransfer.queue.status.error")}: ${label} — ${reason}`,
    severity: "error",
    duration: 8000,
  });
}
