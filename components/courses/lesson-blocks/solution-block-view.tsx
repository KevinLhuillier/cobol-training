import { Lightbulb } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { LessonBlocksView } from "./lesson-blocks-view";
import type { SolutionBlockData } from "./types";

interface SolutionBlockViewProps {
    data: SolutionBlockData;
}

/** Solution d'un exercice, repliée par défaut : l'élève l'ouvre quand il le souhaite. */
export function SolutionBlockView({ data }: SolutionBlockViewProps) {
    const title = data.title?.trim() || "Show solution";

    return (
        // @ts-expect-error - Contournement conflit type Radix/React 19
        <Accordion type="multiple" className="w-full rounded-xl border border-ui-line bg-white px-4">
            <AccordionItem value="solution" className="border-none">
                <AccordionTrigger className="hover:no-underline py-3 text-left cursor-pointer">
                    <span className="flex items-center gap-2 font-bold text-slate-900">
                        <Lightbulb className="h-4 w-4 text-amber-500" />
                        {title}
                    </span>
                </AccordionTrigger>
                <AccordionContent className="pb-4">
                    {data.blocks.length > 0 ? (
                        <LessonBlocksView blocks={data.blocks} />
                    ) : (
                        <p className="text-sm italic text-slate-400">No solution content yet.</p>
                    )}
                </AccordionContent>
            </AccordionItem>
        </Accordion>
    );
}
