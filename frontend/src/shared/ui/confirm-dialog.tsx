import type { ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";

export function ConfirmDialog({
  open,
  title,
  description,
  confirmDisabled = false,
  cancelLabel = "Отмена",
  confirmLabel = "Подтвердить",
  confirmVariant = "default",
  stackedActions = false,
  children,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmDisabled?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  confirmVariant?: "default" | "destructive";
  stackedActions?: boolean;
  children?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus?: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (!onCloseAutoFocus) return;
          event.preventDefault();
          onCloseAutoFocus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter
          className={
            stackedActions
              ? "flex-col sm:flex-col sm:justify-stretch"
              : undefined
          }
        >
          {stackedActions ? (
            <>
              <AlertDialogAction
                data-testid="confirm-accept"
                variant={confirmVariant}
                disabled={confirmDisabled}
                className="w-full"
                onClick={onConfirm}
              >
                {confirmLabel}
              </AlertDialogAction>
              <AlertDialogCancel
                data-testid="confirm-cancel"
                className="w-full"
                onClick={onCancel}
              >
                {cancelLabel}
              </AlertDialogCancel>
            </>
          ) : (
            <>
              <AlertDialogCancel
                data-testid="confirm-cancel"
                onClick={onCancel}
              >
                {cancelLabel}
              </AlertDialogCancel>
              <AlertDialogAction
                data-testid="confirm-accept"
                variant={confirmVariant}
                disabled={confirmDisabled}
                onClick={onConfirm}
              >
                {confirmLabel}
              </AlertDialogAction>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
