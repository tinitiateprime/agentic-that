import { redirect } from "next/navigation";

// Personas moved out of Publishing into their own section.
export default function PublishingPersonasPage() {
  redirect("/personas/manage");
}
