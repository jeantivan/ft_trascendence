"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { MAX_PDF_BYTES, MAX_PDF_NAME_LENGTH } from "@/lib/club-resources/check-pdf";
import { uploadClubResource } from "@/lib/club-resources/upload-club-resource";

const MAX_PDF_MB = MAX_PDF_BYTES / (1024 * 1024);
const TOO_LARGE = `El PDF supera los ${MAX_PDF_MB} MB.`;
// For a 401, here and in the deletion: without a session, trying again always fails
export const SESSION_EXPIRED = "Tu sesión ha caducado; vuelve a iniciar sesión.";

// What is wrong with a chosen file, or null. Only to answer at once: the server checks
// everything again. By extension and not by file.type, which depends on how each
// computer is set up and could refuse a good PDF; the bytes are the server's job.
function findFileError(file: File): string | null {
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return "El archivo debe ser un PDF.";
  }
  if (file.size > MAX_PDF_BYTES) {
    return TOO_LARGE;
  }
  if (file.name.length > MAX_PDF_NAME_LENGTH) {
    return `El nombre del archivo es demasiado largo (máximo ${MAX_PDF_NAME_LENGTH} caracteres).`;
  }
  return null;
}

function uploadErrorMessage(status: number): string {
  if (status === 401) {
    return SESSION_EXPIRED;
  }
  if (status === 413) {
    return TOO_LARGE;
  }
  if (status === 415) {
    return "El archivo no es un PDF válido.";
  }
  return "No se pudo subir el PDF. Inténtalo de nuevo.";
}

interface ClubResourceUploadProps {
  orgId: string;
  // The message to show, or null to remove the previous one. The parent shows it
  onErrorChange: (error: string | null) => void;
}

/**
 * A Manager uploads a PDF to the club: choosing the file sends it (#415).
 */
export function ClubResourceUpload({ orgId, onErrorChange }: ClubResourceUploadProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  // Percentage sent, or null when nothing is being sent
  const [progress, setProgress] = useState<number | null>(null);
  const uploading = progress !== null;

  async function handleChoose(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Without this, choosing the same file again would not fire the event
    event.target.value = "";
    if (!file || uploading) return;

    const fileError = findFileError(file);
    onErrorChange(fileError);
    if (fileError) return;

    setProgress(0);
    const status = await uploadClubResource(orgId, file, setProgress);
    setProgress(null);
    if (status !== 201) {
      onErrorChange(uploadErrorMessage(status));
      return;
    }
    // Asks the server for the page again: the new PDF comes in the list
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleChoose}
        disabled={uploading}
        aria-label="Archivo PDF"
        className="hidden"
      />
      <Button disabled={uploading} onClick={() => inputRef.current?.click()} className="w-full sm:w-auto">
        {uploading ? `Subiendo... ${progress} %` : "Subir PDF"}
      </Button>

      <p className="text-body-sm text-text-secondary">
        Solo PDF, hasta {MAX_PDF_MB} MB. Lo verán todos los miembros del club: no subas datos de salud ni datos
        personales.
      </p>
    </div>
  );
}
