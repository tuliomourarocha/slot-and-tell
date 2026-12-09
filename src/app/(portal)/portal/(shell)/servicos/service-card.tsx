"use client";

import { useState } from "react";

import { ArchiveToggle } from "./archive-toggle";
import { ProfessionalsForm } from "./professionals-form";
import { ServiceForm } from "./service-form";
import styles from "./servicos.module.css";

interface ServiceCardProps {
  service: {
    id: string;
    name: string;
    description: string | null;
    durationMinutes: number;
    priceCents: number;
    archivedAt: string | null;
  };
  professionals: { id: string; name: string }[];
  /** ids dos profissionais atualmente vinculados a este serviço. */
  linkedIds: string[];
}

/** Card de serviço: dados, editar, arquivar/restaurar e profissionais habilitados. */
export function ServiceCard({
  service,
  professionals,
  linkedIds,
}: ServiceCardProps) {
  const [editOpen, setEditOpen] = useState(false);
  const price = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(service.priceCents / 100);

  return (
    <article className={styles.card}>
      <header className={styles.cardHeader}>
        <div>
          <h3>{service.name}</h3>
          {service.description ? (
            <p>{service.description}</p>
          ) : null}
        </div>
        <div className={styles.meta}>
          <span>{service.durationMinutes} min</span>
          <span>{price}</span>
        </div>
      </header>

      <div className={styles.actions}>
        {service.archivedAt ? (
          <ArchiveToggle serviceId={service.id} serviceName={service.name} archived={true} />
        ) : (
          <>
            <ArchiveToggle
              serviceId={service.id}
              serviceName={service.name}
              archived={false}
            />
            <button
              type="button"
              className={styles.editButton}
              onClick={() => setEditOpen((open) => !open)}
            >
              {editOpen ? "Cancelar edição" : "Editar"}
            </button>
            {editOpen && (
              <ServiceForm mode="edit" service={service} />
            )}
            <ProfessionalsForm
              serviceId={service.id}
              serviceName={service.name}
              professionals={professionals}
              linkedIds={linkedIds}
            />
          </>
        )}
      </div>
    </article>
  );
}
