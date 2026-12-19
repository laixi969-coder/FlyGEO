import { notFound } from "next/navigation";
import { readEdition } from "@/lib/geo/clientReportStore";
import { SampleAnswer } from "@/components/client-report/SampleAnswer";
import styles from "@/components/client-report/ClientDashboard.module.css";
export const dynamic = "force-dynamic";
export const metadata = { title: "实测回答快照 · FlyGEO", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export default async function AnswerSnapshot({ params }: { params: Promise<{ id:string; revision:string; question:string; position:string }> }) {
  const { id, revision, question, position } = await params;
  if (!/^[1-9]\d{0,9}$/.test(revision) || ![question,position].every(x => /^\d{1,6}$/.test(x))) notFound();
  const edition = await readEdition(id, Number(revision));
  const q = edition?.data.questions[Number(question)], sample = q?.samples[Number(position)];
  if (!edition || !q || !sample || edition.data.delivery?.originals === false) notFound();
  return (
    <main className={styles.page}>
      <header className={styles.mast}>
        <strong>{edition.data.delivery?.issuer || "FlyGEO"}</strong>
        <a href={"/client-report/" + id}>返回{edition.data.brand}最新报表</a>
      </header>
      <section className={styles.section}>
        <p>第 {revision} 版 · 实测回答快照</p>
        <h1 className="my-3 text-2xl font-semibold">{q.text}</h1>
        <p>{[q.core, q.longTail].filter(Boolean).join(" / ")}</p>
      </section>
      <section className={styles.evidence}>
        <SampleAnswer s={sample} />
      </section>
    </main>
  );
}
