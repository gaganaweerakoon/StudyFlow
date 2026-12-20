import { useState } from 'react';
import { Button } from '../components/ui/button';
import { FileUp } from 'lucide-react';
import { SyllabusDeepImportModal } from './SyllabusDeepImportModal';

export function SyllabusImport({ subject }: { subject: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}
        title="Review units and chapters from a PDF or DOCX before adding them">
        <FileUp />Import Syllabus
      </Button>
      <SyllabusDeepImportModal
        open={open}
        onClose={() => setOpen(false)}
        defaultSubjectId={subject}
      />
    </>
  );
}
