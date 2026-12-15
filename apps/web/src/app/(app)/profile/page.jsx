import { prisma } from "@coldfire/db";
import ProfileWizard from "@/components/profile/ProfileWizard";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Sender profile - Coldfire" };

export default async function ProfilePage() {
  const user = await requireUser();
  const row = await prisma.senderProfile.findUnique({
    where: { userId: user.id },
    select: {
      fullName: true,
      roleTitle: true,
      company: true,
      introText: true,
      postalAddress: true,
      optOutLine: true,
      resumeFileName: true,
      resumeSizeBytes: true,
    },
  });

  const profile = row
    ? {
        fullName: row.fullName,
        roleTitle: row.roleTitle ?? "",
        company: row.company ?? "",
        introText: row.introText,
        postalAddress: row.postalAddress,
        optOutLine: row.optOutLine,
        resume: row.resumeFileName
          ? { fileName: row.resumeFileName, sizeBytes: row.resumeSizeBytes ?? 0 }
          : null,
      }
    : null;

  return <ProfileWizard profile={profile} />;
}
