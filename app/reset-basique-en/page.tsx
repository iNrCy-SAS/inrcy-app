import BasicResetPage, { basicResetMetadata } from "@/app/auth/_components/BasicResetPage";

export const metadata = basicResetMetadata("/reset-basique-en");

export default function Page() {
  return <BasicResetPage path="/reset-basique-en" />;
}
