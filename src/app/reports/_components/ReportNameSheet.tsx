"use client";

import { useId, useState } from "react";
import {
  BottomSheet,
  BottomSheetBody,
  BottomSheetFooter,
} from "@/components/BottomSheet/BottomSheet";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { Label } from "@/libs/design-system/components/label";

/** 新增、另存、重新命名共用的名稱輸入；呼叫端只在要問名稱時掛載 */
export function ReportNameSheet({
  title,
  initialName,
  onSubmit,
  onClose,
}: {
  title: string;
  initialName: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(initialName);

  return (
    <BottomSheet open onOpenChange={(open) => !open && onClose()} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSubmit(name.trim());
        }}
      >
        <BottomSheetBody className="space-y-1.5">
          <Label htmlFor={id}>報表名稱</Label>
          <Input
            id={id}
            value={name}
            maxLength={20}
            onChange={(e) => setName(e.target.value)}
            className="h-10 text-base"
          />
        </BottomSheetBody>
        <BottomSheetFooter>
          <Button type="submit" size="lg" className="w-full" disabled={!name.trim()}>
            儲存
          </Button>
        </BottomSheetFooter>
      </form>
    </BottomSheet>
  );
}
