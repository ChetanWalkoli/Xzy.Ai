import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlanDto } from "@xzy/shared-types";
import { AdminLayout } from "../../components/AdminLayout";
import { ApiClientError } from "../../lib/api-client";
import { adminApi } from "./admin.api";
import styles from "../dashboard/DashboardPages.module.scss";

export function AdminPlansPage() {
  const queryClient = useQueryClient();
  const [editingPlan, setEditingPlan] = useState<PlanDto | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [priceInPaise, setPriceInPaise] = useState("0");
  const [credits, setCredits] = useState("100");
  const [wordLimit, setWordLimit] = useState("1000");
  const [durationDays, setDurationDays] = useState("30");
  const [isActive, setIsActive] = useState(true);
  const [isPublic, setIsPublic] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  const plansQuery = useQuery({
    queryKey: ["admin", "plans"],
    queryFn: adminApi.listPlans
  });

  const createMutation = useMutation({
    mutationFn: adminApi.createPlan,
    onSuccess: async (plan) => {
      setFeedback(`Plan "${plan.name}" created.`);
      resetForm();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "plans"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "auditLogs"] })
      ]);
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({
      planId,
      ...input
    }: { planId: string } & Parameters<typeof adminApi.updatePlan>[1]) =>
      adminApi.updatePlan(planId, input),
    onSuccess: async (plan) => {
      setFeedback(`Plan "${plan.name}" updated.`);
      resetForm();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "plans"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "auditLogs"] })
      ]);
    }
  });

  function resetForm() {
    setEditingPlan(null);
    setName("");
    setSlug("");
    setDescription("");
    setPriceInPaise("0");
    setCredits("100");
    setWordLimit("1000");
    setDurationDays("30");
    setIsActive(true);
    setIsPublic(true);
  }

  function startEdit(plan: PlanDto) {
    setEditingPlan(plan);
    setName(plan.name);
    setSlug(plan.slug);
    setDescription(plan.description);
    setPriceInPaise(String(plan.priceInPaise));
    setCredits(String(plan.credits));
    setWordLimit(String(plan.wordLimit));
    setDurationDays(String(plan.durationDays));
    setIsActive(plan.isActive);
    setIsPublic(plan.isPublic);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (editingPlan) {
      updateMutation.mutate({
        planId: editingPlan.id,
        name: name.trim(),
        description: description.trim(),
        priceInPaise: Number(priceInPaise),
        credits: Number(credits),
        wordLimit: Number(wordLimit),
        durationDays: Number(durationDays),
        isActive,
        isPublic
      });
    } else {
      createMutation.mutate({
        name: name.trim(),
        slug: slug.trim(),
        description: description.trim(),
        priceInPaise: Number(priceInPaise),
        currency: "INR",
        billingInterval: Number(priceInPaise) > 0 ? "one_time_30d" : "none",
        durationDays: Number(durationDays),
        credits: Number(credits),
        wordLimit: Number(wordLimit),
        maxCustomInstructionChars: 500,
        maxDocumentVersions: 10,
        features: [],
        isActive,
        isPublic,
        sortOrder: 0
      });
    }
  }

  const activeError = createMutation.error ?? updateMutation.error;

  return (
    <AdminLayout title="Plans Administration">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <div>
            <h1 className={styles.title}>Plans Administration</h1>
            <p className={styles.subtitle}>
              Create and update subscription passes (all mutations are audit-logged).
            </p>
          </div>
        </div>

        {feedback && (
          <div className={styles.successBanner} role="status">
            <span>{feedback}</span>
          </div>
        )}

        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>
            {editingPlan ? `Edit Plan: ${editingPlan.slug}` : "Create Plan"}
          </h2>
          <form onSubmit={handleSubmit} className={styles.formStack}>
            <div className={styles.twoCol}>
              <label className={styles.fieldLabel}>
                Name
                <input
                  className={`${styles.input} ${styles.fullInput}`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
              <label className={styles.fieldLabel}>
                Slug
                <input
                  className={`${styles.input} ${styles.fullInput}`}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  disabled={Boolean(editingPlan)}
                  required
                />
              </label>
            </div>
            <label className={styles.fieldLabel}>
              Description
              <input
                className={`${styles.input} ${styles.fullInput}`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
              />
            </label>
            <div className={styles.kpiGrid}>
              <label className={styles.fieldLabel}>
                Price (paise)
                <input
                  type="number"
                  className={`${styles.input} ${styles.fullInput}`}
                  value={priceInPaise}
                  onChange={(e) => setPriceInPaise(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                Credits
                <input
                  type="number"
                  className={`${styles.input} ${styles.fullInput}`}
                  value={credits}
                  onChange={(e) => setCredits(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                Word limit
                <input
                  type="number"
                  className={`${styles.input} ${styles.fullInput}`}
                  value={wordLimit}
                  onChange={(e) => setWordLimit(e.target.value)}
                />
              </label>
              <label className={styles.fieldLabel}>
                Duration (days)
                <input
                  type="number"
                  className={`${styles.input} ${styles.fullInput}`}
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value)}
                />
              </label>
            </div>
            <div className={styles.actionsRow}>
              <label className={styles.actionsRow} style={{ fontSize: "13px" }}>
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Active</span>
              </label>
              <label className={styles.actionsRow} style={{ fontSize: "13px" }}>
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                />
                <span>Public</span>
              </label>
            </div>
            {activeError && (
              <div className={styles.errorBanner} role="alert">
                {activeError instanceof ApiClientError
                  ? activeError.message
                  : "Could not save plan."}
              </div>
            )}
            <div className={styles.actionsRow}>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {editingPlan ? "Save Plan Changes" : "Create Plan"}
              </button>
              {editingPlan && (
                <button type="button" className={styles.secondaryButton} onClick={resetForm}>
                  Cancel Edit
                </button>
              )}
            </div>
          </form>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>All Plans</h2>
          </div>
          {plansQuery.isLoading ? (
            <div className={styles.skeleton} />
          ) : plansQuery.isError ? (
            <div className={styles.errorBanner} role="alert">
              <span>Could not load plans.</span>
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Name (Slug)</th>
                    <th>Price (Paise)</th>
                    <th>Credits</th>
                    <th>Word Limit</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(plansQuery.data ?? []).map((p) => (
                    <tr key={p.id}>
                      <td>
                        <span className={styles.rowTitle}>{p.name}</span>{" "}
                        <span className={styles.kpiMeta}>({p.slug})</span>
                      </td>
                      <td className={styles.mono}>
                        {p.currency} {p.priceInPaise}
                      </td>
                      <td className={styles.mono}>{p.credits.toLocaleString()}</td>
                      <td className={styles.mono}>{p.wordLimit.toLocaleString()}</td>
                      <td>
                        <span
                          className={`${styles.badge} ${p.isActive ? styles.badgeSuccess : ""}`}
                        >
                          {p.isActive ? "Active" : "Inactive"}
                        </span>{" "}
                        <span className={styles.badge}>{p.isPublic ? "Public" : "Private"}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`${styles.secondaryButton} ${styles.compactButton}`}
                          onClick={() => startEdit(p)}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
