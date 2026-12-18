// A GitHub user's picture, or their initial on a color of their own until it is
// read (or when there is none: offline, a deleted account).

import { useAvatar } from "../avatars";

function hue(login: string): number {
  let h = 0;
  for (const c of login) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function Avatar({ login, url, size = 20 }: { login: string; url?: string; size?: number }) {
  const src = useAvatar(login, url);
  const style = { width: size, height: size };
  if (src) return <img className="gh-avatar" src={src} style={style} alt="" title={login} draggable={false} />;
  return (
    <span
      className="gh-avatar initial"
      style={{ ...style, fontSize: Math.round(size * 0.5), background: `hsl(${hue(login)} 32% 34%)` }}
      title={login}
      aria-hidden="true"
    >
      {login.charAt(0).toUpperCase()}
    </span>
  );
}
