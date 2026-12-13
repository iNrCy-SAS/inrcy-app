import BasicResetPage from "@/app/auth/_components/BasicResetPage";
import { metadata as resetMetadata } from "@/app/auth/_components/BasicResetPage";

export const metadata = { ...resetMetadata, title: "iNrCy şifreniz" };

export default function Page() {
  return <BasicResetPage path="/reset-basique-tr" />;
}
