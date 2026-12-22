import { ButtonLink } from "@/components/button";
import { AuthCard } from "@/features/auth/auth-card";

export default function NotFound() {
  return (
    <AuthCard title="Nothing here" lead="The address is wrong, the page is gone, or your account has no access to it. Demo workspaces are deleted within a day.">
      <ButtonLink href="/" variant="primary">Go to the start page</ButtonLink>
    </AuthCard>
  );
}
