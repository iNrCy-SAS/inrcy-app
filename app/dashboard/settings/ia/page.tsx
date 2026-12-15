import { redirect } from "next/navigation";

export default function PersonalizationRedirect() {
  redirect("/dashboard/personnalisation?section=communication");
}
