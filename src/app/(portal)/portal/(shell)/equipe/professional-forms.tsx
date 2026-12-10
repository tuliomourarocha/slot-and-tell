// Formulários da área Equipe (issue #11, T4/T5). Client islands mínimos:
// só os forms com estado de erro usam useActionState (criar, editar,
// vincular); desativar/desvincular são form actions de servidor diretas.
// Confirmações sensíveis ficam atrás de details/summary — abrir e confirmar
// sem client JS. Erros inline com role="alert" e foco no campo.
"use client";

import { useActionState, useEffect, useRef } from "react";
import type { RefObject } from "react";

import {
  createProfessionalAction,
  linkProfessionalMembershipAction,
  setProfessionalActiveAction,
  unlinkProfessionalMembershipAction,
  updateProfessionalAction,
  type LinkFormState,
  type ProfessionalFormState,
} from "@/app/actions/professionals";
import type { ProfessionalAdminSummary } from "@/modules/catalog";

import styles from "./equipe.module.css";

const EMPTY_PROFESSIONAL_STATE: ProfessionalFormState = {
  error: null,
  errors: {},
  values: { name: "" },
};

const EMPTY_LINK_STATE: LinkFormState = { error: null, values: { email: "" } };

/** Foco vai ao campo com erro (checklist de acessibilidade). */
function useFocusOnError(error: string | null, fieldRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    if (error) fieldRef.current?.focus();
  }, [error, fieldRef]);
}

function SubmitButton({
  className,
  label,
  isPending,
}: {
  className: string | undefined;
  label: string;
  isPending: boolean;
}) {
  return (
    <button type="submit" className={className} disabled={isPending}>
      {isPending ? <span className={styles.spinner} aria-hidden="true" /> : null}
      {label}
    </button>
  );
}

/** Cadastro de profissional — sempre visível para admin (1 tela, ≤30s). */
export function CreateProfessionalForm() {
  const [state, formAction, isPending] = useActionState(
    createProfessionalAction,
    EMPTY_PROFESSIONAL_STATE,
  );
  const nameRef = useRef<HTMLInputElement>(null);
  useFocusOnError(state.errors.name ?? state.error, nameRef);

  return (
    <form action={formAction} className={styles.createForm} noValidate>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="prof-novo-nome">
          Novo profissional
        </label>
        <input
          ref={nameRef}
          className={styles.input}
          id="prof-novo-nome"
          name="name"
          type="text"
          autoComplete="off"
          maxLength={120}
          defaultValue={state.values.name}
          placeholder="Ex.: Ana Souza…"
          spellCheck={false}
          aria-invalid={state.errors.name ? true : undefined}
          aria-describedby={state.errors.name ? "prof-novo-nome-erro" : undefined}
        />
        {state.errors.name ? (
          <p className={styles.fieldError} id="prof-novo-nome-erro" role="alert">
            {state.errors.name}
          </p>
        ) : null}
      </div>
      <SubmitButton className={styles.submit} label="Adicionar" isPending={isPending} />
      {state.error ? <p className={styles.formError} role="alert">{state.error}</p> : null}
    </form>
  );
}

/** Ações da linha (só admin renderiza): editar, desativar/reativar, vínculo. */
export function ProfessionalRowActions({ professional }: { professional: ProfessionalAdminSummary }) {
  return (
    <div className={styles.rowActions}>
      <EditDisclosure professional={professional} />
      <ToggleDisclosure professional={professional} />
      {professional.linkedUserEmail ? (
        <UnlinkForm professional={professional} />
      ) : (
        <LinkDisclosure professional={professional} />
      )}
    </div>
  );
}

function EditDisclosure({ professional }: { professional: ProfessionalAdminSummary }) {
  const [state, formAction, isPending] = useActionState(
    updateProfessionalAction,
    EMPTY_PROFESSIONAL_STATE,
  );
  const nameRef = useRef<HTMLInputElement>(null);
  const error = state.errors.name ?? state.error;
  useFocusOnError(error, nameRef);
  const errorId = `prof-editar-erro-${professional.id}`;

  return (
    <details className={styles.disclosure}>
      <summary>Editar nome</summary>
      <form action={formAction} className={styles.inlineForm} noValidate>
        <input type="hidden" name="professionalId" value={professional.id} />
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`prof-editar-${professional.id}`}>
            Nome
          </label>
          <input
            ref={nameRef}
            className={styles.input}
            id={`prof-editar-${professional.id}`}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={120}
            defaultValue={state.values.name || professional.name}
            spellCheck={false}
            aria-invalid={state.errors.name ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
        </div>
        <SubmitButton className={styles.smallSubmit} label="Salvar" isPending={isPending} />
        {error ? (
          <p className={styles.formError} id={errorId} role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </details>
  );
}

/** Desativar/reativar: details com aviso é a confirmação (zero client JS). */
function ToggleDisclosure({ professional }: { professional: ProfessionalAdminSummary }) {
  const active = professional.active;

  return (
    <details className={styles.disclosure}>
      <summary>{active ? "Desativar" : "Reativar"}</summary>
      <form action={setProfessionalActiveAction} className={styles.inlineForm}>
        <input type="hidden" name="professionalId" value={professional.id} />
        <input type="hidden" name="active" value={active ? "false" : "true"} />
        <p className={styles.hint}>
          {active
            ? "Sai das opções de agenda e habilitações; reservas e vínculos ficam preservados."
            : "Volta a aparecer na agenda e nas habilitações do catálogo."}
        </p>
        <SubmitButton
          className={active ? styles.warnButton : styles.smallSubmit}
          label={active ? "Confirmar desativação" : "Confirmar reativação"}
          isPending={false}
        />
      </form>
    </details>
  );
}

function LinkDisclosure({ professional }: { professional: ProfessionalAdminSummary }) {
  const [state, formAction, isPending] = useActionState(
    linkProfessionalMembershipAction,
    EMPTY_LINK_STATE,
  );
  const emailRef = useRef<HTMLInputElement>(null);
  useFocusOnError(state.error, emailRef);
  const errorId = `prof-vinculo-erro-${professional.id}`;

  return (
    <details className={styles.disclosure}>
      <summary>Vincular login</summary>
      <form action={formAction} className={styles.inlineForm} noValidate>
        <input type="hidden" name="professionalId" value={professional.id} />
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`prof-vinculo-${professional.id}`}>
            E-mail da conta
          </label>
          <input
            ref={emailRef}
            className={styles.input}
            id={`prof-vinculo-${professional.id}`}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="nome@empresa.com"
            defaultValue={state.values.email}
            spellCheck={false}
            aria-invalid={state.error ? true : undefined}
            aria-describedby={state.error ? errorId : undefined}
          />
        </div>
        <SubmitButton className={styles.smallSubmit} label="Vincular" isPending={isPending} />
        {state.error ? (
          <p className={styles.formError} id={errorId} role="alert">
            {state.error}
          </p>
        ) : null}
        <p className={styles.hint}>
          A conta precisa existir (a pessoa faz login no portal antes do vínculo).
        </p>
      </form>
    </details>
  );
}

/** Desvincular é reversível e idempotente: form action direta. */
function UnlinkForm({ professional }: { professional: ProfessionalAdminSummary }) {
  return (
    <form action={unlinkProfessionalMembershipAction} className={styles.unlinkForm}>
      <input type="hidden" name="professionalId" value={professional.id} />
      <button type="submit" className={styles.ghostButton}>
        Desvincular login
      </button>
    </form>
  );
}
