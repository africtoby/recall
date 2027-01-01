import { CampaignLedger } from "@/components/campaign-ledger";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignLedger campaignId={id} />;
}
