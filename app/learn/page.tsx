import type { Metadata } from "next";
import { LessonPath } from "../../components/course/lesson-path";

export const metadata: Metadata = {
  title: "Learn · Train a Robot",
  description: "Learn reinforcement learning by training a robot, one idea per lesson.",
  alternates: { canonical: "/learn/" },
};

export default function LearnPage() {
  return <LessonPath />;
}
