import type { Metadata } from "next";

import { EmptyState } from "@/components/ui";
import {
  listManagedServices,
  listServiceProfessionalLinks,
  listTenantProfessionals,
} from "@/modules/catalog";
import type { Membership } from "@/modules/auth";

import PortalPage from "../portal-page";
import { ArchiveToggle } from "./archive-toggle";
import { ServiceCard } from "./service-card";
import { ServiceForm } from "./service-form";
import styles from "./servicos.module.css";

export const metadata: Metadata = { title: "Serviços · Agenda SaaS" };

export default async function ServicosPage() {
  return (
    <PortalPage area="servicos">
      {async ({ membership }: { membership: Membership }) => {
        const tenantId = membership.tenantId;

        const [services, professionals, links] = await Promise.all([
          listManagedServices(tenantId),
          listTenantProfessionals(tenantId),
          listServiceProfessionalLinks(tenantId),
        ]);

        const active = services.filter((service) => !service.archivedAt);
        const archived = services.filter((service) => service.archivedAt);

        return (
          <section className={styles.page}>
            <h1>Serviços</h1>

            <ServiceForm mode="create" />

            <div className={styles.section}>
              <h2>Catálogo ativo</h2>
              {active.length > 0 ? (
                active.map((service) => (
                  <ServiceCard
                    key={service.id}
                    service={service}
                    professionals={professionals}
                    linkedIds={links[service.id] ?? []}
                  />
                ))
              ) : (
                <EmptyState
                  title="Nenhum serviço ativo"
                  description="Cadastre o primeiro serviço acima para que ele apareça nos filtros da agenda."
                />
              )}
            </div>

            <div className={styles.section}>
              <h2>Arquivados</h2>
              {archived.length > 0 ? (
                archived.map((service) => (
                  <div key={service.id} className={styles.archivedRow}>
                    <span>{service.name}</span>
                    <ArchiveToggle
                      serviceId={service.id}
                      serviceName={service.name}
                      archived={true}
                    />
                  </div>
                ))
              ) : (
                <EmptyState
                  title="Nenhum serviço arquivado"
                  description="Serviços arquivados aparecem aqui e podem ser restaurados a qualquer momento, preservando o histórico de agendamentos."
                />
              )}
            </div>
          </section>
        );
      }}
    </PortalPage>
  );
}
