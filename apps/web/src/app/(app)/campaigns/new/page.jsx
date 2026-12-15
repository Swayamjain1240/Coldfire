import CampaignForm from "@/components/campaigns/CampaignForm";
import { requireUser } from "@/lib/session";

export const metadata = { title: "New campaign - Coldfire" };

export default async function NewCampaignPage() {
  await requireUser();
  return <CampaignForm />;
}
