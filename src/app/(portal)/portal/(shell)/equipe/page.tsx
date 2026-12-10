import type { Metadata } from "next";

import { EmptyState, ErrorState } from "@/components/ui";
import type { Membership } from "@/modules/auth";
import { listProfessionalsForManagement } from "@/modules/catalog";
import type { ProfessionalAdminSummary } from "@/modules/catalog";

import { CreateProfessionalForm, ProfessionalRowActions } from "./professional-forms";

import PortalPage from "../portal-page";
import styles from "./equipe.module.css";

export const metadata: Metadata = { title: "Equipe · Agenda SaaS" };

// Gestão de equipe (issue #11): o profissional da agenda existe antes de ter
// login. Escrita é admin-only (actions com requiredRoles ["admin"] + RLS
// professionals_insert/update_admin); recepção vê a lista em leitura, sem os
// dados de vínculo (RPC admin-only) — o login é gestão de acesso, não de agenda.
// Zero client-fetch — formulários são server actions com revalidate.
export default function EquipePage() {
  return (
    <PortalPage area="equipe">
      {async ({ membership }: { membership: Membership }) => (
        <EquipeContent tenantId={membership.tenantId} isAdmin={membership.role === "admin"} />
      )}
    </PortalPage>
  );
}

interface EquipeContentProps {
  tenantId: string;
  isAdmin: boolean;
}

async function EquipeContent({ tenantId, isAdmin }: EquipeContentProps) {
  let professionals: ProfessionalAdminSummary[];
  try {
    professionals = await listProfessionalsForManagement(tenantId, {
      includeLinkedEmails: isAdmin,
    });
  } catch (error) {
    console.error("portal/equipe · falha ao ler a equipe", error);
    return (
      <section className={styles.page}>
        <h1>Equipe</h1>
        <ErrorState
          title="Não foi possível carregar a equipe"
          description="Tente novamente em instantes. Se o problema persistir, fale com a administração."
        />
      </section>
    );
  }

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>Equipe</h1>
        <p className={styles.intro}>
          Profissionais da agenda da empresa ativa. O cadastro vem antes do
          login: um profissional pode existir sem conta, e o login é vinculado
          depois com o e-mail de uma conta existente.
        </p>
      </header>

      {isAdmin ? <CreateProfessionalForm /> : null}

      {professionals.length === 0 ? (
        <EmptyState
          title="Nenhum profissional cadastrado"
          description="Cadastre o primeiro profissional da agenda — ele pode existir antes de ter login."
        >
          <ul>
            <li>Depois, vincule um login informando o e-mail de uma conta existente.</li>
            <li>Desativar é reversível: reservas e habilitações ficam preservados.</li>
          </ul>
        </EmptyState>
      ) : (
        <ul className={styles.list}>
          {professionals.map((professional) => (
            <li key={professional.id} className={styles.card}>
              <div className={styles.cardHead}>
                <h3 className={styles.name}>{professional.name}</h3>
                <span
                  className={professional.active ? styles.statusActive : styles.statusInactive}
                >
                  {professional.active ? "Ativo" : "Inativo"}
                </span>
              </div>
              {isAdmin ? (
                <p className={styles.linkInfo}>
                  {professional.linkedUserEmail ? (
                    <>
                      Login vinculado: <strong>{professional.linkedUserEmail}</strong>
                    </>
                  ) : (
                    "Sem login vinculado"
                  )}
                </p>
              ) : null}
              {isAdmin ? <ProfessionalRowActions professional={professional} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
