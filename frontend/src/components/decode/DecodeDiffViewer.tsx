import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { SideBySideDiff } from "@/components/ui/SideBySideDiff";

interface Props {
  leftTitle: string;
  rightTitle: string;
  leftText: string;
  rightText: string;
  onClose: () => void;
}

export function DecodeDiffViewer({ onClose, ...props }: Props) {
  const { t } = useTranslation();
  return (
    <ModalDialog title={t("decode.diffTitle")} onClose={onClose} className="h-[82vh] w-[92vw] max-w-[1100px]">
      <SideBySideDiff {...props} />
    </ModalDialog>
  );
}
