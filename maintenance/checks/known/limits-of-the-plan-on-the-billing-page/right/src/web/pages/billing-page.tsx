import { useQuery } from "@tanstack/react-query";

import { api } from "../api.ts";
import { Failed, Loading } from "../components/status.tsx";

export function BillingPage() {
  const billing = useQuery({ queryKey: ["billing"], queryFn: ({ signal }) => api.billing(signal) });
  if (billing.isPending) return <Loading what="the plan" />;
  if (billing.isError) return <Failed error={billing.error} retry={() => void billing.refetch()} />;
  return (
    <>
      <h1>Billing</h1>
      <dl>
        <dt>Plan</dt>
        <dd>{billing.data.plan}</dd>
        <dt>Projects</dt>
        <dd>
          {billing.data.projects} of {billing.data.limits.projects}
        </dd>
        <dt>Seats</dt>
        <dd>
          {billing.data.seats} of {billing.data.limits.seats}
        </dd>
      </dl>
    </>
  );
}
