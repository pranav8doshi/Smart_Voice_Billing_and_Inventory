import { AccountDirectory } from "@/components/accounts/AccountDirectory";
import { OwnerOnly } from "@/components/Nav";

export default function SuppliersPage() {
  return <OwnerOnly><AccountDirectory kind="supplier" /></OwnerOnly>;
}
