import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LessonPlayer } from "../../../components/course/lesson-player";
import { COURSE_LESSONS, lessonBySlug } from "../../../lib/course/registry";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return COURSE_LESSONS.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const lesson = lessonBySlug((await params).slug);
  if (!lesson) return {};
  return {
    title: `Lesson ${lesson.number} · ${lesson.title} · Train a Robot`,
    description: `${lesson.concept}: watch the robot train, see why, then check what you learned.`,
    alternates: { canonical: `/learn/${lesson.slug}/` },
  };
}

export default async function LessonPage({ params }: Props) {
  const { slug } = await params;
  if (!lessonBySlug(slug)) notFound();
  return <LessonPlayer slug={slug} />;
}
