import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { deemedInterestTotal, isDeemedInterest, lateRate, payoffQuote } from "@daebu/engine";
import { loadLoan, pct, todaySeoul, won } from "@/lib/data";
import { TabBar } from "../../TabBar";

export const dynamic = "force-dynamic";

export default async function LoanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const { id } = await params;
  const { date } = await searchParams;
  const { source, loan } = await loadLoan(id);
  if (source === "login-required") redirect("/login");
  if (!loan) notFound();

  const today = todaySeoul();
  const payoffDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date > loan.executedOn ? date : today > loan.executedOn ? today : loan.maturesOn;

  // 금액은 전부 엔진이 계산한다 (화면에서 직접 계산하지 않음)
  const q = payoffQuote({
    principal: loan.principal,
    agreedRate: loan.agreedRate,
    startDate: loan.executedOn,
    payoffDate,
    interestPaid: loan.interestPaid,
    costs: loan.costs,
    prepayFeeRate: payoffDate < loan.maturesOn ? loan.prepayFeeRate : 0,
  });
  const total = q.principalDue + q.interestDue + q.prepayFeeDue;

  return (
    <main className="wrap">
      <Link href="/" className="back">
        ← 홈
      </Link>
      <header className="top">
        <div>
          <h1>{loan.borrowerLabel}</h1>
          <div className="sub">{loan.address}</div>
        </div>
        <span className={`pill ${loan.status}`}>{loan.status}</span>
      </header>

      <section className="card">
        <dl className="kv">
          <dt>원금</dt>
          <dd>{won(loan.principal)}</dd>
          <dt>약정금리</dt>
          <dd>연 {pct(loan.agreedRate)}</dd>
          <dt>연체금리</dt>
          <dd>연 {pct(lateRate(loan.agreedRate))}</dd>
          <dt>실행일 · 만기</dt>
          <dd>
            {loan.executedOn} · {loan.maturesOn}
          </dd>
          <dt>중도상환수수료</dt>
          <dd>{pct(loan.prepayFeeRate)}</dd>
          <dt>중개</dt>
          <dd>{loan.broker ?? "직접"}</dd>
          <dt>받은 이자</dt>
          <dd>{won(loan.interestPaid)}</dd>
        </dl>
      </section>

      <h2>비용 원장 · 간주이자 {won(deemedInterestTotal(loan.costs))}</h2>
      <div className="list">
        {loan.costs.length === 0 && <div className="empty">확인된 비용이 없어요. 법무사 영수증이 오면 등록하세요.</div>}
        {loan.costs.map((c, i) => (
          <div key={i} className="card">
            <div className="row">
              <span className="title">{c.item.replaceAll("_", " ")}</span>
              <span>{won(c.amount)}</span>
            </div>
            <div className="meta">
              {c.payer} 지급 · {isDeemedInterest(c) ? "간주이자 포함" : "간주이자 제외"}
            </div>
          </div>
        ))}
      </div>

      <h2>상환 견적</h2>
      <section className="card">
        <form className="form" method="get">
          <input type="date" name="date" defaultValue={payoffDate} min={loan.executedOn} aria-label="상환일" />
          <button type="submit">계산</button>
        </form>
        <dl className="kv">
          <dt>경과일수</dt>
          <dd>{q.days}일</dd>
          <dt>법정 상한(이자성 합계)</dt>
          <dd>{won(q.cap)}</dd>
          <dt>원금</dt>
          <dd>{won(q.principalDue)}</dd>
          <dt>미수이자</dt>
          <dd>{won(q.interestDue)}</dd>
          <dt>중도상환수수료</dt>
          <dd>{won(q.prepayFeeDue)}</dd>
          <dt>받을 금액</dt>
          <dd className="strong">{won(total)}</dd>
          <dt>실질 연이율</dt>
          <dd>{pct(q.effectiveRate)}</dd>
        </dl>
        {q.notes.length > 0 && (
          <ul className="note">
            {q.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        <div className="foot">규칙 {q.ruleVersion} · 실질 연이율 20% 이내로 자동 조정</div>
      </section>
      <TabBar active="home" />
    </main>
  );
}
