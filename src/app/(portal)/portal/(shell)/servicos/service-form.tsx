"use client";

import { useActionState, useEffect, useRef } from "react";

import {
  createServiceAction,
  type CatalogActionState,
  updateServiceAction,
} from "@/app/actions/catalog";

import styles from "./servicos.module.css";

interface ServiceFormProps {
  mode: "create" | "edit";
  service?: {
    id: string;
    name: string;
    description: string | null;
    durationMinutes: number;
    priceCents: number;
  };
}

/** Formulário nativo de criação/edição de serviço (useActionState, padrão login-form).
   Funciona sem JS (server action) e exibe erro inline com JS. */
export function ServiceForm({ mode, service }: ServiceFormProps) {
  const initialState: CatalogActionState = { error: null };
  const [state, formAction, isPending] = useActionState(
    mode === "create" ? createServiceAction : updateServiceAction,
    initialState,
  );
  const nameRef = useRef<HTMLInputElement>(null);

  // Erro inline: foco volta ao primeiro campo (checklist de acessibilidade).
  useEffect(() => {
    if (state.error) nameRef.current?.focus();
  }, [state.error]);

  const isEdit = mode === "edit";
  const priceDefault = isEdit ? String((service?.priceCents ?? 0) / 100) : "";

  return (
    <form action={formAction} className={styles.form} noValidate>
      {isEdit && service ? (
        <input type="hidden" name="serviceId" value={service.id} />
      ) : null}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="service-name">
          Nome do serviço
        </label>
        <input
          ref={nameRef}
          id="service-name"
          name="name"
          defaultValue={isEdit ? service?.name : ""}
          maxLength={80}
          required
          aria-describedby={state.error ? "service-form-error" : undefined}
          aria-invalid={state.error ? true : undefined}
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="service-description">
          Descrição
        </label>
        <textarea
          id="service-description"
          name="description"
          defaultValue={isEdit ? (service?.description ?? "") : ""}
          maxLength={500}
          placeholder="O que o serviço inclui…"
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="service-duration">
          Duração (minutos)
        </label>
        <input
          id="service-duration"
          name="durationMinutes"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          defaultValue={isEdit ? String(service?.durationMinutes) : ""}
          required
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="service-price">
          Preço (R$)
        </label>
        <input
          id="service-price"
          name="priceReais"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          defaultValue={priceDefault}
          required
        />
      </div>
      {state.error ? (
        <p className={styles.error} id="service-form-error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className={styles.submit} type="submit" disabled={isPending}>
        {isPending ? (
          <>
            <span className={styles.spinner} aria-hidden="true" />
            {isEdit ? "Salvando…" : "Criando…"}
          </>
        ) : (
          isEdit ? "Salvar alterações" : "Criar serviço"
        )}
      </button>
    </form>
  );
}
