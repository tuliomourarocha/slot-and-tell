"use client";

import { useActionState, useEffect, useRef } from "react";

import type { ProfessionalSummary } from "@/modules/catalog";
import type { ServiceFormState } from "@/app/actions/catalog";

import styles from "./service-form.module.css";

const EMPTY_STATE: ServiceFormState = {
  error: null,
  errors: {},
  values: { name: "", description: "", durationMinutes: "", price: "" },
};

export interface ServiceFormProps {
  /** Server action com assinatura de useActionState (criar ou atualizar). */
  action: (state: ServiceFormState, formData: FormData) => Promise<ServiceFormState>;
  /** Vazio para criar; valores do serviço para editar (eco server-side). */
  initialState?: ServiceFormState;
  submitLabel: string;
  /** Presente na edição: id gravado em campo oculto. */
  serviceId?: string;
  /** Profissionais ativos da empresa — opções das habilitações. */
  professionals: ProfessionalSummary[];
  /** Habilitações vigentes (marcadas por padrão). */
  enabledProfessionalIds: string[];
}

export function ServiceForm({
  action,
  initialState = EMPTY_STATE,
  submitLabel,
  serviceId,
  professionals,
  enabledProfessionalIds,
}: ServiceFormProps) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const durationRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const formErrorRef = useRef<HTMLParagraphElement>(null);

  // Erro inline: foco vai ao primeiro campo inválido (checklist de acessibilidade).
  useEffect(() => {
    const target = state.errors.name
      ? nameRef
      : state.errors.description
        ? descriptionRef
        : state.errors.durationMinutes
          ? durationRef
          : state.errors.price
            ? priceRef
            : state.error
              ? formErrorRef
              : null;
    target?.current?.focus();
  }, [state.errors.name, state.errors.description, state.errors.durationMinutes, state.errors.price, state.error]);

  const enabled = new Set(enabledProfessionalIds);

  return (
    <form action={formAction} noValidate className={styles.form}>
      {serviceId ? <input type="hidden" name="serviceId" value={serviceId} /> : null}

      <div className={styles.field}>
        <label className={styles.label} htmlFor="service-name">
          Nome
        </label>
        <input
          ref={nameRef}
          className={styles.input}
          id="service-name"
          name="name"
          type="text"
          autoComplete="off"
          maxLength={120}
          defaultValue={state.values.name}
          placeholder="Ex.: Corte…"
          spellCheck={false}
          aria-invalid={state.errors.name ? true : undefined}
          aria-describedby={state.errors.name ? "service-name-error" : undefined}
        />
        {state.errors.name ? (
          <p className={styles.fieldError} id="service-name-error" role="alert">
            {state.errors.name}
          </p>
        ) : null}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="service-description">
          Descrição <span className={styles.optional}>(opcional)</span>
        </label>
        <textarea
          ref={descriptionRef}
          className={styles.input}
          id="service-description"
          name="description"
          rows={3}
          maxLength={500}
          defaultValue={state.values.description}
          placeholder="Ex.: Corte na tesoura ou máquina com acabamento…"
          aria-invalid={state.errors.description ? true : undefined}
          aria-describedby={state.errors.description ? "service-description-error" : undefined}
        />
        {state.errors.description ? (
          <p className={styles.fieldError} id="service-description-error" role="alert">
            {state.errors.description}
          </p>
        ) : null}
      </div>

      <div className={styles.fieldPair}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-duration">
            Duração (minutos)
          </label>
          <input
            ref={durationRef}
            className={styles.input}
            id="service-duration"
            name="durationMinutes"
            type="text"
            inputMode="numeric"
            spellCheck={false}
            defaultValue={state.values.durationMinutes}
            placeholder="Ex.: 40"
            aria-invalid={state.errors.durationMinutes ? true : undefined}
            aria-describedby={state.errors.durationMinutes ? "service-duration-error" : undefined}
          />
          {state.errors.durationMinutes ? (
            <p className={styles.fieldError} id="service-duration-error" role="alert">
              {state.errors.durationMinutes}
            </p>
          ) : null}
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="service-price">
            Preço
          </label>
          <input
            ref={priceRef}
            className={styles.input}
            id="service-price"
            name="price"
            type="text"
            inputMode="decimal"
            spellCheck={false}
            defaultValue={state.values.price}
            placeholder="Ex.: 45,90…"
            aria-invalid={state.errors.price ? true : undefined}
            aria-describedby={state.errors.price ? "service-price-error" : undefined}
          />
          {state.errors.price ? (
            <p className={styles.fieldError} id="service-price-error" role="alert">
              {state.errors.price}
            </p>
          ) : null}
        </div>
      </div>

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Profissionais habilitados</legend>
        <p className={styles.hint}>
          Marque quem pode executar este serviço — a agenda oferece horários apenas desses
          profissionais. Salvar substitui a lista atual.
        </p>
        {professionals.length === 0 ? (
          <p className={styles.hint}>
            Nenhum profissional ativo cadastrado ainda. Salve o serviço e habilite a equipe depois.
          </p>
        ) : (
          <ul className={styles.checkList}>
            {professionals.map((professional) => (
              <li key={professional.id}>
                {/* Label envolve o checkbox: label e input no mesmo hit target. */}
                <label className={styles.checkItem}>
                  <input
                    type="checkbox"
                    name="habilitacoes"
                    value={professional.id}
                    defaultChecked={enabled.has(professional.id)}
                  />
                  <span>{professional.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      {state.error ? (
        <p ref={formErrorRef} className={styles.formError} id="service-form-error" role="alert" tabIndex={-1}>
          {state.error}
        </p>
      ) : null}

      <button type="submit" className={styles.submit} disabled={isPending}>
        {isPending ? (
          <>
            <span className={styles.spinner} aria-hidden="true" />
            Salvando…
          </>
        ) : (
          submitLabel
        )}
      </button>
    </form>
  );
}
