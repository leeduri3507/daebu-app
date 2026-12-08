import Link from "next/link";
import { redirect } from "next/navigation";
import { loadLoans, man, nextDueDate, pct, summarize, todaySeoul } from "@/lib/data";
import { TabBar } from "./TabBar";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { source, loans } = await loadLoans();
  if (source === "login-required") redirect("/login");

  const today = todaySeoul();
  const s = summarize(loans, today);

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>오늘</h1>
          <div className="sub">{today.replaceAll("-", ".")}</div>
        </div>
      </header>

      {source === "demo" && (
        <div className="banner">예시 데이터로 보는 중이에요. Supabase를 연결하면 실제 채권이 표시됩니다.</div>
      )}

      <section className="metrics">
        <div className="metric">
          <div className="label">대출 잔액</div>
          <div className="value">{man(s.balance)}</div>
        </div>
        <div className="metric">
          <div className="label">월 이자(30일)</div>
          <div className="value">{man(s.monthlyInterest)}</div>
        </div>
        <div className="metric">
          <div className="label">연체</div>
          <div className={`value ${s.overdue ? "warn" : ""}`}>{s.overdue}건</div>
        </div>
      </section>

      <h2>할 일 {s.tasks.length}</h2>
      <div className="list">
        {s.tasks.length === 0 && <div className="empty">오늘은 처리할 일이 없어요.</div>}
        {s.tasks.map((t, i) => (
          <Link key={i} href={`/loans/${t.loanId}`} className={`card task ${t.tone}`}>
            <div className="title">{t.title}</div>
            <div className="meta">{t.detail}</div>
          </Link>
        ))}
      </div>

      <h2>채권 {s.activeCount}건</h2>
      <div className="list">
        {loans.map((l) => (
          <Link key={l.id} href={`/loans/${l.id}`} className="card">
            <div className="row">
              <span className="title">{l.borrowerLabel}</span>
              <span className={`pill ${l.status}`}>{l.status}</span>
            </div>
            <div className="meta">{l.address}</div>
            <div className="meta">
              {man(l.principal)} · 연 {pct(l.agreedRate)} · 다음 납입 {nextDueDate(l.executedOn, today).slice(5).replace("-", "/")} · 만기{" "}
              {l.maturesOn.replaceAll("-", ".")}
            </div>
          </Link>
        ))}
      </div>
      <TabBar active="home" />
    </main>
  );
}
