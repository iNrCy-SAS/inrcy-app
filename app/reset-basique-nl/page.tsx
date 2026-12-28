import BasicResetPage, { basicResetMetadata } from "@/app/auth/_components/BasicResetPage";

export const metadata = basicResetMetadata("/reset-basique-nl");

export default function Page() {
  return <BasicResetPage path="/reset-basique-nl" />;
}
