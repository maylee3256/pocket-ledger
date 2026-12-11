import { PageHeader } from "@/components/Layout/PageHeader";
import { AccountsPlaceholder } from "./_components/AccountsPlaceholder";

export default function Page() {
  return (
    <>
      <PageHeader title="帳戶" />
      <AccountsPlaceholder />
    </>
  );
}
