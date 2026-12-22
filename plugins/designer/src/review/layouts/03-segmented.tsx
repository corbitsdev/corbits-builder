import { useState } from "react";
import { ChoiceSegments } from "@corbits-builder/plugin-ui/choice-segments";
import { EvenPictures } from "./pictures.tsx";
import { shotsOf } from "./products.tsx";
import { FormFactorTabs, Room, type Review } from "./room.tsx";
import styles from "./layouts.module.css";

/** One form factor and one screen at a time, its states side by side as large as the page allows. */
export function Segmented({ review }: { review: Review }) {
  const { formFactors } = review.product;
  const [id, setId] = useState<string>();
  const [name, setName] = useState<string>();
  const own = formFactors.find((one) => one.id === id) ?? formFactors[0];
  const screen =
    own?.screens.find((one) => one.name === name) ?? own?.screens[0];
  if (own === undefined || screen === undefined) return null;
  const bar = own.screens.length > 1 ? 48 : 0;
  return (
    <Room
      review={review}
      approving={own}
      middle={<FormFactorTabs review={review} choice={own} onChoose={setId} />}
    >
      {(room) => (
        <>
          {bar === 0 ? null : (
            <div className={styles.screenTabs} style={{ height: bar }}>
              <ChoiceSegments
                label="Screen"
                options={own.screens.map((one) => ({
                  id: one.name,
                  label: one.name,
                }))}
                choice={screen.name}
                onChoose={setName}
              />
            </div>
          )}
          <EvenPictures
            review={review}
            room={{ width: room.width, height: room.height - bar }}
            groups={shotsOf(own, screen).map((picture) => ({
              key: picture.key,
              pictures: [picture],
            }))}
          />
        </>
      )}
    </Room>
  );
}
