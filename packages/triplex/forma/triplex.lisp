; Pure data for @triplex-build/triplex/derivation. The host owns execution.
(export TriplexCapture TriplexReplay TriplexCase TriplexRequirement
        triplex-capture triplex-replay triplex-case triplex-requirement)

(type TriplexCapture {:configSnapshot String :validAt Int :recordedPosition Int})
(: triplex-capture (-> String Int Int TriplexCapture))
(define triplex-capture [release instant position]
  {:configSnapshot release :validAt instant :recordedPosition position})

(type TriplexReplay {:until Int :maxSteps Int})
(: triplex-replay (-> Int Int TriplexReplay))
(define triplex-replay [until limit] {:until until :maxSteps limit})

(type TriplexCase {:when (Map String Bool) :code String})
(: triplex-case (-> String Bool String TriplexCase))
(define triplex-case [condition expected code]
  {:when (assoc (: {} (Map String Bool)) condition expected) :code code})

(type TriplexRequirement {:key String :cases (List TriplexCase) :otherwise String})
(: triplex-requirement (-> String (List TriplexCase) String TriplexRequirement))
(define triplex-requirement [key cases fallback]
  {:key key :cases cases :otherwise fallback})
