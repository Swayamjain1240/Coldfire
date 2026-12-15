import Link from "next/link";
import { redirect } from "next/navigation";
import AuthCard from "@/components/auth/AuthCard";
import SignInForm from "@/components/auth/SignInForm";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Sign in - Coldfire" };

export default async function SignInPage() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");

  return (
    <AuthCard
      title="Welcome back"
      subtitle="Sign in to manage your outreach."
      footer={
        <>
          New to Coldfire?{" "}
          <Link href="/signup" className="font-medium text-orange-400 hover:text-orange-300">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm />
    </AuthCard>
  );
}
