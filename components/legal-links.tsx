/** The same links on every page. The imprint of Benno UG is on lars.ai (§ 5 DDG: one click away). */
export const IMPRINT_URL = "https://lars.ai/en/imprint";

/** The public repository. */
export const CODE_URL = "https://github.com/tnfru/trainarobot";

/** Not one of `LegalLinks`: the lab keeps those in its crowded header, this one goes into the footers. */
export function CodeLink({ children = "Code on GitHub" }: { children?: string }) {
  return <a href={CODE_URL}>{children}</a>;
}

export function LegalLinks() {
  return (
    <>
      <a href="https://github.com/tnfru/trainarobot/issues">Feedback</a>
      <a href={IMPRINT_URL}>Imprint</a>
      <a href="/datenschutz/">Privacy Policy</a>
    </>
  );
}

export const SIMULATION_NOTICE = "Simulation for learning only, not for real robots. Not an offering of a robot manufacturer.";
