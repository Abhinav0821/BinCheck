import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/LoginForm";

export const metadata: Metadata = { title: "Sign in · BinCheck" };

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="mx-auto mt-10 h-96 max-w-md animate-pulse rounded-2xl bg-card" />}>
      <LoginForm />
    </Suspense>
  );
}
