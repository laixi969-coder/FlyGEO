"use client";
import { useSyncExternalStore, useEffect } from "react";
import { GuestMonitor } from "./GuestMonitor";
import { useGeoStore } from "@/store/useGeoStore";
import { storageStatus, subscribeStorage, storageError } from "@/store/workspaceStorage";

export function WorkspaceBoundary({ children }: { children: React.ReactNode }) {
  const status = useSyncExternalStore(subscribeStorage, storageStatus, () => "loading");
  useEffect(() => {
    const protect = (e: BeforeUnloadEvent) => {
      if (["writing", "error"].includes(storageStatus())) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);
  if (status === "loading")
    return (
      <main className="p-6" role="status">
        正在读取品牌与历史原文…
      </main>
    );
  if (status === "unavailable")
    return (
      <main className="p-6" role="alert">
        本机工作区无法读取。已停止写入，请检查浏览器的存储权限和可用空间。
        <button className="fg-btn-secondary p-3" onClick={() => location.reload()}>
          重新读取
        </button>
      </main>
    );
  return (
    <>
      {status === "error" && (
        <div className="fixed inset-x-0 top-0 z-[200] bg-red-50 p-3 text-center text-red-900" role="alert">
          {storageError}{" "}
          <button className="underline" onClick={() => useGeoStore.setState({})}>
            重试保存
          </button>
        </div>
      )}
      <GuestMonitor>{children}</GuestMonitor>
    </>
  );
}
