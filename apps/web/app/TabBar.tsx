import Link from "next/link";

export function TabBar({ active }: { active: "home" | "chat" }) {
  return (
    <nav className="tabbar">
      <Link href="/" className={active === "home" ? "on" : ""}>
        홈
      </Link>
      <span className="tabbar-soon" style={{ fontSize: 12, color: "var(--quiet)", padding: "4px 12px", opacity: 0.5 }}>
        대화 (준비 중)
      </span>
    </nav>
  );
}
