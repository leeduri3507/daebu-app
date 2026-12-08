import type { MetadataRoute } from "next";

// 홈 화면에 추가하면 앱처럼 열리는 설치형 웹앱(PWA) 설정
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "대부 채권 관리",
    short_name: "채권관리",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f5f7",
    theme_color: "#1f3a5f",
    lang: "ko",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
