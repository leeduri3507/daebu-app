"use client";

import { createBrowserClient } from "@supabase/ssr";
import { useState } from "react";

export default function Login() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/auth/callback`, shouldCreateUser: false },
    });
    if (error) {
      setState("error");
      setMsg(error.message);
    } else setState("sent");
  }

  return (
    <main className="wrap">
      <header className="top">
        <h1>로그인</h1>
      </header>
      {state === "sent" ? (
        <div className="card">메일로 로그인 링크를 보냈어요. 이 기기에서 링크를 눌러 주세요.</div>
      ) : (
        <form className="card" onSubmit={send}>
          <p className="meta" style={{ marginTop: 0 }}>
            등록된 대부업자 계정 이메일을 입력하세요. 초대받지 않은 이메일은 로그인할 수 없어요.
          </p>
          <div className="form">
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
            <button type="submit">링크 받기</button>
          </div>
          {state === "error" && <p className="note">{msg}</p>}
        </form>
      )}
    </main>
  );
}
