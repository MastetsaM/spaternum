// The "Money" box on a client's page: this year's income, expenses and net per book. Stub; filled by 03-reports.
// Props are fixed by the contract (money/00-contract_spec.md).

export type ClientMoneyProps = { clientId: string };

export function ClientMoney(_props: ClientMoneyProps) {
  return <h2>Money</h2>;
}
