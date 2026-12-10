import type { Metadata } from "next";
import Link from "next/link";

import { ErrorState } from "@/components/ui";
import { listTenantProfessionals } from "@/modules/catalog";
import type { ProfessionalSummary } from "@/modules/catalog";

import { createServiceAction } from "@/app/actions/catalog";

import PortalPage from "../../portal-page";
import { ServiceForm } from "../service-form";
import styles from "../servicos.module.css";

export const metadata: Metadata = { title: "Novo serviço · Agenda SaaS" };

export default function NovoServicoPage() {
  return (
    <PortalPage area="servicos">
      {async ({ membership }) => <NovoServicoContent tenantId={membership.tenantId} />}
    </PortalPage>
  );
}

interface NovoServicoContentProps {
  tenantId: string;
}

async function NovoServicoContent({ tenantId }: NovoServicoContentProps) {
  let professionals: ProfessionalSummary[];
  try {
    professionals = await listTenantProfessionals(tenantId);
  } catch (error) {
    console.error("portal/servicos/novo · falha ao ler a equipe", error);
    return (
      <section className={styles.page}>
        <h1>Novo serviço</h1>
        <ErrorState
          title="Não foi possível carregar a equipe"
          description="Tente novamente em instantes. Se o problema persistir, fale com a administração."
        />
      </section>
    );
  }

  return (
    <section className={styles.page}>
      <Link href="/portal/servicos" className={styles.backLink}>
        Voltar para serviços
      </Link>
      <h1>Novo serviço</h1>
      <ServiceForm
        action={createServiceAction}
        submitLabel="Criar serviço"
        professionals={professionals}
        enabledProfessionalIds={[]}
      />
    </section>
  );
}
