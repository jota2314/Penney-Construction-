import type { ReactNode } from "react";
import { requireOwnProject } from "@/lib/auth/require-own-project";

export default async function OwnProjectLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  await requireOwnProject((await params).id);
  return children;
}
