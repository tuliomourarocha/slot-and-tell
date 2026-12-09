"use client";

import { useActionState } from "react";

import {
  updateProfessionalsAction,
  type CatalogActionState,
} from "@/app/actions/catalog";

import styles from "./servicos.module.css";

interface ProfessionalsFormProps {
  serviceId: string;
  serviceName: string;
  professionals: { id: string; name: string }[];
  /** ids dos profissionais atualmente vinculados a este serviço. */
  linkedIds: string[];
}

/** Checkbox group de profissionais habilitados para o serviço.
   O envio vazio é válido (serviço sem vínculos). Funciona sem JS. */
export function ProfessionalsForm({
  serviceId,
  serviceName,
  professionals,
  linkedIds,
}: ProfessionalsFormProps) {
  const initialState: CatalogActionState = { error: null };
  const [state, formAction, isPending] = useActionState(updateProfessionalsAction, initialState);
  const linked = new Set(linkedIds);

  return (
    <form action={formAction} className={styles.form} noValidate>
      <input type="hidden" name="serviceId" value={serviceId} />
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Profissionais habilitados para «{serviceName}»</legend>
        <p className={styles.hint}>
          Marque os profissionais que podem executar este serviço. Deixe todos
          desmarcados para salvar sem vínculos.
        </p>
        <div className={styles.group} role="group">
          {professionals.map((pro) => (
            <label key={pro.id} className={styles.field}>
              <input
                type="checkbox"
                name="professional"
                value={pro.id}
                defaultChecked={linked.has(pro.id)}
              />
              {pro.name}
            </label>
          ))}
        </div>
      </fieldset>
      {state.error ? <p className={styles.error} role="alert">{state.error}</p> : null}
      <button className={styles.submit} type="submit" disabled={isPending}>
        {isPending ? "Salvando habilitações…" : "Salvar habilitações"}
      </button>
    </form>
  );
}
