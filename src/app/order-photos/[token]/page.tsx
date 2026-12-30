import type { Metadata } from "next";
import { OrderPhotos } from "@/components/materials/order-photos";
import { openPhotoLink, PhotoLinkError } from "@/lib/materials/order-photos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Pictures for Rick | Penney Construction", referrer: "no-referrer", robots: { index: false, follow: false },
};

async function load(token: string) {
  try { return { opened: await openPhotoLink(token), problem: null }; }
  catch (e) { return { opened: null, problem: e instanceof PhotoLinkError ? e.message : "The order did not load. Try again." }; }
}

export default async function OrderPhotosPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { opened, problem } = await load(token);
  const stop = problem ?? (opened && !opened.open ? "Rick has already finished this order. Ask Claude to send Rick a new one." : null);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 pb-10 pt-8">
      {stop || !opened ? (
        <><h1 className="text-2xl font-bold">Pictures for Rick</h1><p className="mt-3 text-muted-foreground">{stop}</p></>
      ) : (
        <OrderPhotos
          token={token} number={opened.order.order_number} job={opened.job} pickup={!!opened.pickupFrom} practice={!!opened.order.test_for}
          lines={opened.lines.map((l) => ({ id: l.id as string, name: l.item_name as string, hasPhoto: !!l.photo_path }))}
        />
      )}
    </main>
  );
}
