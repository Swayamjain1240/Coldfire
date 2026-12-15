import Link from "next/link";
import { redirect } from "next/navigation";
import AuthCard from "@/components/auth/AuthCard";
import SignUpForm from "@/components/auth/SignUpForm";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Create account - Coldfire" };

export default async function SignUpPage() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");

  return (
    <AuthCard
      title="Create your account"
      subtitle="Start sending personal mail the safe way."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/signin" className="font-medium text-orange-400 hover:text-orange-300">
            Sign in
          </Link>
        </>
      }
    >
      <SignUpForm />
    </AuthCard>
  );
}
