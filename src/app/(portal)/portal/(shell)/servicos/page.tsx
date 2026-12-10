import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState, ErrorState } from "@/components/ui";
import { listServicesForManagement } from "@/modules/catalog";
import type { ServiceAdminSummary } from "@/modules/catalog";

import { archiveServiceAction, restoreServiceAction } from "@/app/actions/catalog";

import PortalPage from "../portal-page";
import styles from "./servicos.module.css";

export const metadata: Metadata = { title: "Serviços · Agenda SaaS" };

// Gestão do catálogo (issue #9): zero client JS — arquivar/restaurar são
// form actions de servidor; preços e números com Intl no servidor.
export default function ServicosPage() {
  return (
    <PortalPage area="servicos">
      {async ({ membership }) => <ServicosContent tenantId={membership.tenantId} />}
    </PortalPage>
  );
}

interface ServicosContentProps {
  tenantId: string;
}

async function ServicosContent({ tenantId }: ServicosContentProps) {
  let services: ServiceAdminSummary[];
  try {
    services = await listServicesForManagement(tenantId);
  } catch (error) {
    console.error("portal/servicos · falha ao ler o catálogo", error);
    return (
      <section className={styles.page}>
        <h1>Serviços</h1>
        <ErrorState
          title="Não foi possível carregar o catálogo"
          description="Tente novamente em instantes. Se o problema persistir, fale com a administração."
        />
      </section>
    );
  }

  const active = services.filter((service) => service.archivedAt === null);
  const archived = services.filter((service) => service.archivedAt !== null);
  const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const numbers = new Intl.NumberFormat("pt-BR");

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>Serviços</h1>
          <p className={styles.intro}>
            Catálogo da empresa ativa: duração, preço e profissionais habilitados.
            Arquivar tira o serviço da agenda sem apagar o histórico de reservas —
            e pode ser desfeito a qualquer momento.
          </p>
        </div>
        <Link href="/portal/servicos/novo" className={styles.newLink}>
          Novo serviço
        </Link>
      </header>

      {services.length === 0 ? (
        <EmptyState
          title="Catálogo vazio"
          description="Cadastre o primeiro serviço para abri-lo na agenda."
        >
          <ul>
            <li>Defina nome, descrição, duração e preço.</li>
            <li>Depois, habilite quais profissionais executam o serviço.</li>
          </ul>
          <Link href="/portal/servicos/novo" className={styles.newLink}>
            Criar o primeiro serviço
          </Link>
        </EmptyState>
      ) : (
        <>
          <section aria-labelledby="servicos-ativos">
            <h2 id="servicos-ativos" className={styles.sectionTitle}>
              Ativos <span className={styles.count}>({numbers.format(active.length)})</span>
            </h2>
            {active.length === 0 ? (
              <p className={styles.sectionEmpty}>
                Nenhum serviço ativo. Restaure um serviço arquivado ou crie um novo.
              </p>
            ) : (
              <ul className={styles.list}>
                {active.map((service) => (
                  <li key={service.id} className={styles.card}>
                    <div className={styles.cardHead}>
                      <h3 className={styles.name}>{service.name}</h3>
                      <span className={styles.price}>{money.format(service.priceCents / 100)}</span>
                    </div>
                    {service.description ? (
                      <p className={styles.description}>{service.description}</p>
                    ) : null}
                    <div className={styles.cardFooter}>
                      <span className={styles.duration}>
                        {numbers.format(service.durationMinutes)} min
                      </span>
                      <div className={styles.actions}>
                        <Link
                          href={`/portal/servicos/${service.id}`}
                          className={styles.editLink}
                        >
                          Editar
                        </Link>
                        <form action={archiveServiceAction}>
                          <input type="hidden" name="serviceId" value={service.id} />
                          <button type="submit" className={styles.ghostButton}>
                            Arquivar
                          </button>
                        </form>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {archived.length > 0 ? (
            <section aria-labelledby="servicos-arquivados">
              <h2 id="servicos-arquivados" className={styles.sectionTitle}>
                Arquivados <span className={styles.count}>({numbers.format(archived.length)})</span>
              </h2>
              <details className={styles.archivedDetails}>
                <summary>Mostrar serviços arquivados</summary>
                <ul className={styles.list}>
                  {archived.map((service) => (
                    <li key={service.id} className={styles.card}>
                      <div className={styles.cardHead}>
                        <h3 className={styles.name}>{service.name}</h3>
                        <span className={styles.price}>{money.format(service.priceCents / 100)}</span>
                      </div>
                      {service.description ? (
                        <p className={styles.description}>{service.description}</p>
                      ) : null}
                      <div className={styles.cardFooter}>
                        <span className={styles.duration}>
                          {numbers.format(service.durationMinutes)} min
                        </span>
                        <div className={styles.actions}>
                          <Link
                            href={`/portal/servicos/${service.id}`}
                            className={styles.editLink}
                          >
                            Ver
                          </Link>
                          <form action={restoreServiceAction}>
                            <input type="hidden" name="serviceId" value={service.id} />
                            <button type="submit" className={styles.ghostButton}>
                              Restaurar
                            </button>
                          </form>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}
