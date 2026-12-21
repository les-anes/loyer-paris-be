---- MODULE address_dig_flow_TTrace_1797854346 ----
EXTENDS Sequences, TLCExt, Toolbox, Naturals, TLC, address_dig_flow

_expression ==
    LET address_dig_flow_TEExpression == INSTANCE address_dig_flow_TEExpression
    IN address_dig_flow_TEExpression!expression
----

_trace ==
    LET address_dig_flow_TETrace == INSTANCE address_dig_flow_TETrace
    IN address_dig_flow_TETrace!trace
----

_inv ==
    ~(
        TLCGet("level") = Len(_TETrace)
        /\
        address = ("10 rue de la paix")
        /\
        threw = (FALSE)
        /\
        postalCode = ("null")
        /\
        coordinates = ("set")
        /\
        geocoderState = ("ok")
        /\
        textIndex = (0)
        /\
        outcome = ("success")
    )
----

_init ==
    /\ address = _TETrace[1].address
    /\ coordinates = _TETrace[1].coordinates
    /\ postalCode = _TETrace[1].postalCode
    /\ outcome = _TETrace[1].outcome
    /\ geocoderState = _TETrace[1].geocoderState
    /\ threw = _TETrace[1].threw
    /\ textIndex = _TETrace[1].textIndex
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
        /\ address  = _TETrace[i].address
        /\ address' = _TETrace[j].address
        /\ coordinates  = _TETrace[i].coordinates
        /\ coordinates' = _TETrace[j].coordinates
        /\ postalCode  = _TETrace[i].postalCode
        /\ postalCode' = _TETrace[j].postalCode
        /\ outcome  = _TETrace[i].outcome
        /\ outcome' = _TETrace[j].outcome
        /\ geocoderState  = _TETrace[i].geocoderState
        /\ geocoderState' = _TETrace[j].geocoderState
        /\ threw  = _TETrace[i].threw
        /\ threw' = _TETrace[j].threw
        /\ textIndex  = _TETrace[i].textIndex
        /\ textIndex' = _TETrace[j].textIndex

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("address_dig_flow_TTrace_1797854346.json", _TETrace)

=============================================================================

 Note that you can extract this module `address_dig_flow_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `address_dig_flow_TEExpression.tla` file takes precedence 
  over the module `address_dig_flow_TEExpression` below).

---- MODULE address_dig_flow_TEExpression ----
EXTENDS Sequences, TLCExt, Toolbox, Naturals, TLC, address_dig_flow

expression == 
    [
        \* To hide variables of the `address_dig_flow` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        address |-> address
        ,coordinates |-> coordinates
        ,postalCode |-> postalCode
        ,outcome |-> outcome
        ,geocoderState |-> geocoderState
        ,threw |-> threw
        ,textIndex |-> textIndex
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_addressUnchanged |-> address = address'
        
        \* Format the `address` variable as Json value.
        \* ,_addressJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(address)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_addressModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].address # _TETrace[s-1].address
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE address_dig_flow_TETrace ----
\*EXTENDS IOUtils, TLC, address_dig_flow
\*
\*trace == IODeserialize("address_dig_flow_TTrace_1797854346.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE address_dig_flow_TETrace ----
EXTENDS TLC, address_dig_flow

trace == 
    <<
    ([address |-> "null",threw |-> FALSE,postalCode |-> "null",coordinates |-> "null",geocoderState |-> "ok",textIndex |-> 0,outcome |-> "pending"]),
    ([address |-> "10 rue de la paix",threw |-> FALSE,postalCode |-> "null",coordinates |-> "set",geocoderState |-> "ok",textIndex |-> 0,outcome |-> "success"])
    >>
----


=============================================================================

---- CONFIG address_dig_flow_TTrace_1797854346 ----

INVARIANT
    _inv

CHECK_DEADLOCK
    \* CHECK_DEADLOCK off because of PROPERTY or INVARIANT above.
    FALSE

INIT
    _init

NEXT
    _next

CONSTANT
    _TETrace <- _trace

ALIAS
    _expression
=============================================================================
\* Generated on Mon Dec 21 12:59:06 GMT+1 2026