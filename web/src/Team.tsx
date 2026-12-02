import { ArrowUpRight } from "lucide-react";

const PEOPLE = [
  { name: "Udbhav Ram", role: "PhD Student, Medical Physics", photo: "/team/udbhav-ram.webp", affiliation: "Zhang Lab · Department of Medical Physics",
    bio: "Udbhav is a Medical Physics PhD student advised by Dr. Ran Zhang. He trained at McMaster University and spent five years in clinical AI and treatment-planning research with UAB Radiation Oncology. In the Zhang Lab, he leads ProtocolIQ and works on AI agents, CT Forge, RadKev and PixelPrint phantoms.",
    link: "https://udbhavram.com/", label: "Udbhav’s website" },
  { name: "Ran Zhang, PhD", role: "Assistant Professor, Medical Physics & Radiology", photo: "/team/ran-zhang.webp", affiliation: "Zhang Lab · Departments of Medical Physics and Radiology",
    bio: "Ran leads the Zhang Lab at UW–Madison. He earned his PhD at Tsinghua University and joined UW–Madison as a postdoctoral researcher before becoming an Assistant Scientist and faculty member. His group develops AI for X-ray and CT imaging, from reconstruction and protocol selection to radiology decision models.",
    link: "https://www.radiology.wisc.edu/profile/ran-zhang", label: "Ran’s faculty profile" },
];

export function Team() {
  return <div className="guest min-h-full bg-sheet"><div className="mx-auto max-w-[1040px] px-4 pb-14 pt-8 sm:px-8 sm:pt-12">
    <header className="max-w-[72ch]">
      <h1 className="text-[2.25rem] font-extrabold leading-tight tracking-[-0.035em] sm:text-[3rem]">About Us</h1>
      <p className="mt-4 text-lead text-ink-2">We’re <strong className="font-bold text-ink">Slice, Slice Baby</strong> — the team behind ProtocolIQ.</p>
      <p className="mt-3 text-ui leading-relaxed text-ink-2">Built in the Zhang Lab at the University of Wisconsin–Madison for the RSNA 2026 Vibe Coding Hackathon, ProtocolIQ brings CT protocol decisions, source evidence and the technologist handoff into one workflow.</p>
    </header>
    <section aria-labelledby="team-title" className="mt-8 sm:mt-10">
      <h2 id="team-title" className="border-t-2 border-ink pt-4 text-title font-extrabold tracking-[-0.02em]">Meet the team</h2>
      <div className="mt-5 grid gap-8 md:grid-cols-2 md:gap-10">{PEOPLE.map((person) => <article key={person.name}>
        <div className="flex items-start gap-4">
          <img src={person.photo} alt={`Portrait of ${person.name.replace(", PhD", "")}`} width="112" height="136" className="h-[136px] w-28 shrink-0 rounded-box object-cover object-top" />
          <div className="min-w-0 pt-1"><h3 className="text-title font-extrabold tracking-[-0.02em]">{person.name}</h3><p className="mt-1 text-ui font-semibold">{person.role}</p><p className="mt-2 text-meta leading-relaxed text-mute">{person.affiliation}<br />University of Wisconsin–Madison</p></div>
        </div>
        <p className="mt-4 max-w-[65ch] text-ui leading-relaxed text-ink-2">{person.bio}</p>
        <a href={person.link} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-9 items-center gap-1 text-ui font-semibold text-guest underline underline-offset-4">{person.label}<ArrowUpRight className="size-4" aria-hidden /></a>
      </article>)}</div>
      <p className="mt-6 text-meta text-mute">Profiles and portraits from the <a href="https://zhanglab.up.railway.app/people/" target="_blank" rel="noopener noreferrer" className="font-semibold text-guest underline underline-offset-4">Zhang Lab team page</a>.</p>
    </section>
    <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t-2 border-ink pt-5 text-ui">
      <a href="#/about" className="font-semibold text-guest underline underline-offset-4">Explore the Overview and guided tour</a>
      <a href="https://github.com/udiram/ProtocolIQ_RSNA" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-4">View the source on GitHub<ArrowUpRight className="size-4" aria-hidden /></a>
      <p className="w-full max-w-[80ch] text-meta text-mute">Affiliations identify the team’s academic home. ProtocolIQ is a hackathon prototype, not an official UW–Madison, ACR or GE HealthCare product, and is not for clinical use.</p>
    </footer>
  </div></div>;
}
