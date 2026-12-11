import { whatsappChannel } from "@/lib/channel";

/** "Follow our WhatsApp Channel" card. Renders nothing until WHATSAPP_CHANNEL_URL is set. Server component. */
export default function ChannelLink({ title, body, cta }: { title: string; body: string; cta: string }) {
  const url = whatsappChannel();
  if (!url) return null;
  return (
    <section className="card flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="font-semibold">💬 {title}</h2>
        <p className="text-sm text-stone-600">{body}</p>
      </div>
      <a href={url} target="_blank" rel="noopener noreferrer" className="btn-green btn-sm shrink-0">{cta}</a>
    </section>
  );
}
