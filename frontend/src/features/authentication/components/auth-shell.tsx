import { Brand } from "@/shared/components/brand";
import { Icon } from "@/shared/components/icon";
import Script from "next/script";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      {process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID && (
        <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" />
      )}
      <section className="account">
        <Brand />
        <div className="form-wrap">{children}</div>
        <footer><Icon name="link" />Joining as a candidate? Use your invitation link.</footer>
      </section>
      <aside className="landscape" aria-hidden="true">
        <div className="editor">
          <div className="titlebar">
            <span className="dots"><i /><i /><i /></span>
            <span><b>JS</b> solution.js</span>
            <span className="people"><i />Live</span>
          </div>
          <div className="code">
            <div><em>function</em> <strong>twoSum</strong>(nums, target) {"{"}</div>
            <div>  <em>const</em> seen = <em>new</em> <strong>Map</strong>();<span className="caret first">Alex</span></div>
            <div />
            <div>  <em>for</em> (<em>let</em> i = <b>0</b>; i &lt; nums.length; i++) {"{"}</div>
            <div>    <em>const</em> diff = target - nums[i];</div>
            <div>    <em>if</em> (seen.<strong>has</strong>(diff)) {"{"}</div>
            <div>      <em>return</em> [seen.<strong>get</strong>(diff), i];</div>
            <div>{"    }"}</div>
            <div>    seen.<strong>set</strong>(nums[i], i);<span className="caret second">Sam</span></div>
            <div>{"  }"}</div>
            <div>{"}"}</div>
          </div>
        </div>
      </aside>
    </main>
  );
}
