import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { DevicePreview, type PreviewDevice } from "./device-preview.tsx";

const ORDERS_PAGE = `data:text/html,${encodeURIComponent(`<!doctype html>
<html><body style="font-family: system-ui; margin: 0; padding: 24px">
<h1>Orders</h1>
<p>Saturday, 66 orders.</p>
<ul><li>Lemon cake, 2pm</li><li>Sourdough x4, 9am</li></ul>
</body></html>`)}`;

function Preview({ initialDevice }: { initialDevice: PreviewDevice }) {
  const [device, setDevice] = useState(initialDevice);
  return (
    <div style={{ height: 640 }}>
      <DevicePreview
        page={{ app: ORDERS_PAGE, title: "Bakery orders" }}
        device={device}
        onDevice={setDevice}
      />
    </div>
  );
}

const meta = {
  title: "Components/Workspace/DevicePreview",
  component: Preview,
  args: { initialDevice: "desktop" },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Preview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = { tags: ["visual"] };

export const Phone: Story = { args: { initialDevice: "phone" } };
