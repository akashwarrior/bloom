"use client";

import { useState } from "react";
import { Capabilities } from "./capabilities";
import { Compare } from "./compare";
import { Questions } from "./faq";
import { LandingFooter } from "./footer";
import { LandingHeader } from "./header";
import { Hero } from "./hero";
import { Pricing } from "./pricing";

export function LandingPage() {
  const [demoRequest, requestDemo] = useState(0);
  return (
    <div id="top" className="relative">
      <LandingHeader />
      <main>
        <Hero onDemo={() => requestDemo((value) => value + 1)} />
        <Compare key={demoRequest} initialLive={demoRequest > 0} />
        <Capabilities />
        <Pricing />
        <Questions />
      </main>
      <LandingFooter />
    </div>
  );
}
