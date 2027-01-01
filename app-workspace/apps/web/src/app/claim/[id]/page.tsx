import { ClaimExperience } from "@/components/claim-experience";

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClaimExperience allocationId={id} />;
}
