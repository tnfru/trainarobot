import type { Metadata } from "next";
import { LabWorkspace } from "../../components/lab-workspace";

export const metadata: Metadata = {
  title: "Lab · Train a Robot",
  description: "Train a robot with PPO or DQN on seven challenges, tune every setting, and build your own levels.",
  alternates: { canonical: "/lab/" },
};

export default function LabPage() {
  return <LabWorkspace />;
}
