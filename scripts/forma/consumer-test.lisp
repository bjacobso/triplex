(import "@triplex-build/triplex" [triplex-capture triplex-replay triplex-case triplex-requirement])
(import "forma:test" [test is=])
(test "pinned world"
  (is= (triplex-capture "a" 1 2) {:configSnapshot "a" :validAt 1 :recordedPosition 2}))
(test "bounded replay"
  (is= (triplex-replay 10 2) {:until 10 :maxSteps 2}))
(test "policy fallback"
  (is= (get (triplex-requirement "entry" [(triplex-case "approved" true "allow")] "review")
            :otherwise)
       "review"))
