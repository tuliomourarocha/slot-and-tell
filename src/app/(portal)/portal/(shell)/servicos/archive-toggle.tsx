"use client";

import { useActionState } from "react";

import {
  archiveServiceAction,
  type CatalogActionState,
} from "@/app/actions/catalog";

import styles from "./servicos.module.css";

interface ArchiveToggleProps {
  serviceId: string;
  serviceName: string;
  /** Se já está arquivado, o botão restaura; caso contrário, arquiva. */
  archived: boolean;
}

/** Botão de arquivar/restaurar. Funciona sem JS (server action) e exibe erro inline com JS. */
export function ArchiveToggle({ serviceId, serviceName, archived }: ArchiveToggleProps) {
  const initialState: CatalogActionState = { error: null };
  const [state, formAction, isPending] = useActionState(archiveServiceAction, initialState);
  const willArchive = !archived;

  return (
    <form action={formAction} noValidate>
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="archived" value={String(willArchive)} />
      <button
        className={`${styles.button} ${willArchive ? styles.buttonDanger : ""}`}
        type="submit"
        disabled={isPending}
      >
        {isPending ? (
          willArchive ? "Arquivando…" : "Restaurando…"
        ) : (
          willArchive ? `Arquivar «${serviceName}»` : `Restaurar «${serviceName}»`
        )}
      </button>
      {state.error ? <p className={styles.error} role="alert">{state.error}</p> : null}
    </form>
  );
}
