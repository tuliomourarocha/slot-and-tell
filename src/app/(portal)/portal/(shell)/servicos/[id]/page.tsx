import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ErrorState } from "@/components/ui";
import {
  formatPriceInput,
  getServiceDetail,
  listTenantProfessionals,
} from "@/modules/catalog";
import type { ProfessionalSummary, ServiceDetail } from "@/modules/catalog";

import { restoreServiceAction, updateServiceAction } from "@/app/actions/catalog";
import type { ServiceFormState } from "@/app/actions/catalog";

import PortalPage from "../../portal-page";
import { ServiceForm } from "../service-form";
import styles from "../servicos.module.css";

export const metadata: Metadata = { title: "Editar serviço · Agenda SaaS" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function singleParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

interface EditarServicoPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function EditarServicoPage({ params, searchParams }: EditarServicoPageProps) {
  const { id } = await params;
  const query = await searchParams;
  const aviso = singleParam(query.aviso);

  return (
    <PortalPage area="servicos">
      {async ({ membership }) => (
        <EditarServicoContent tenantId={membership.tenantId} serviceId={id} aviso={aviso} />
      )}
    </PortalPage>
  );
}

interface EditarServicoContentProps {
  tenantId: string;
  serviceId: string;
  aviso: string | null;
}

async function EditarServicoContent({ tenantId, serviceId, aviso }: EditarServicoContentProps) {
  if (!UUID_PATTERN.test(serviceId)) notFound();

  let service: ServiceDetail | null = null;
  let professionals: ProfessionalSummary[] = [];
  try {
    [service, professionals] = await Promise.all([
      getServiceDetail(tenantId, serviceId),
      listTenantProfessionals(tenantId),
    ]);
  } catch (error) {
    console.error("portal/servicos · falha ao ler o serviço", error);
    return (
      <section className={styles.page}>
        <h1>Serviço</h1>
        <ErrorState
          title="Não foi possível carregar o serviço"
          description="Tente novamente em instantes. Se o problema persistir, fale com a administração."
        />
      </section>
    );
  }

  // id forjado na URL nunca chega a renderizar (RLS também confina no banco).
  if (!service) notFound();

  const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const numbers = new Intl.NumberFormat("pt-BR");

  if (service.archivedAt !== null) {
    // Serviço arquivado: somente leitura com ação Restaurar (edição exige restaurar).
    // Map para lookup O(1) dos nomes (padrão js-index-maps; nomesById da agenda).
    const nameById = new Map(professionals.map((professional) => [professional.id, professional.name]));
    const enabledNames = service.enabledProfessionalIds
      .map((id) => nameById.get(id) ?? null)
      .filter((name): name is string => name !== null);

    return (
      <section className={styles.page}>
        <Link href="/portal/servicos" className={styles.backLink}>
          Voltar para serviços
        </Link>
        <header className={styles.readonlyHead}>
          <h1>{service.name}</h1>
          <span className={styles.archivedBadge}>Arquivado</span>
        </header>
        <dl className={styles.readonly}>
          <div>
            <dt>Descrição</dt>
            <dd>{service.description ?? "—"}</dd>
          </div>
          <div>
            <dt>Duração</dt>
            <dd>{numbers.format(service.durationMinutes)} min</dd>
          </div>
          <div>
            <dt>Preço</dt>
            <dd>{money.format(service.priceCents / 100)}</dd>
          </div>
          <div>
            <dt>Habilitações</dt>
            <dd>
              {enabledNames.length > 0
                ? enabledNames.join(", ")
                : "Nenhum profissional habilitado"}
            </dd>
          </div>
        </dl>
        <p className={styles.readonlyNote}>
          Serviço arquivado é somente leitura: restaure para editar. As reservas existentes
          continuam válidas com os dados gravados no momento da marcação.
        </p>
        <form action={restoreServiceAction}>
          <input type="hidden" name="serviceId" value={service.id} />
          <button type="submit" className={styles.primaryButton}>
            Restaurar serviço
          </button>
        </form>
      </section>
    );
  }

  const initialState: ServiceFormState = {
    error: null,
    errors: {},
    values: {
      name: service.name,
      description: service.description ?? "",
      durationMinutes: String(service.durationMinutes),
      price: formatPriceInput(service.priceCents),
    },
  };

  return (
    <section className={styles.page}>
      <Link href="/portal/servicos" className={styles.backLink}>
        Voltar para serviços
      </Link>
      <h1>Editar serviço</h1>
      {aviso === "habilitacoes" ? (
        <p className={styles.notice} role="status">
          O serviço foi criado, mas as habilitações não foram salvas naquele momento. Confira a
          lista abaixo e salve novamente.
        </p>
      ) : null}
      <ServiceForm
        action={updateServiceAction}
        initialState={initialState}
        submitLabel="Salvar alterações"
        serviceId={service.id}
        professionals={professionals}
        enabledProfessionalIds={service.enabledProfessionalIds}
      />
    </section>
  );
}
