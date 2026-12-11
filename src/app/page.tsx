import { PageHeader } from "@/components/Layout/PageHeader";
import { TransactionsHome } from "./_components/TransactionsHome";

/** 首頁就是記帳明細（靜態輸出不支援 redirect，所以不另外導頁） */
export default function Page() {
  return (
    <>
      <PageHeader title="明細" />
      <TransactionsHome />
    </>
  );
}
