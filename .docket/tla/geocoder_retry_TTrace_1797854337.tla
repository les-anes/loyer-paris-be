---- MODULE geocoder_retry_TTrace_1797854337 ----
EXTENDS Sequences, TLCExt, geocoder_retry, Toolbox, Naturals, TLC

_expression ==
    LET geocoder_retry_TEExpression == INSTANCE geocoder_retry_TEExpression
    IN geocoder_retry_TEExpression!expression
----

_trace ==
    LET geocoder_retry_TETrace == INSTANCE geocoder_retry_TETrace
    IN geocoder_retry_TETrace!trace
----

_inv ==
    ~(
        TLCGet("level") = Len(_TETrace)
        /\
        result = ("unavailable")
        /\
        lastError = ("ResponseDrift")
        /\
        retryCount = (1)
        /\
        attempt = (1)
    )
----

_init ==
    /\ result = _TETrace[1].result
    /\ retryCount = _TETrace[1].retryCount
    /\ attempt = _TETrace[1].attempt
    /\ lastError = _TETrace[1].lastError
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
        /\ result  = _TETrace[i].result
        /\ result' = _TETrace[j].result
        /\ retryCount  = _TETrace[i].retryCount
        /\ retryCount' = _TETrace[j].retryCount
        /\ attempt  = _TETrace[i].attempt
        /\ attempt' = _TETrace[j].attempt
        /\ lastError  = _TETrace[i].lastError
        /\ lastError' = _TETrace[j].lastError

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("geocoder_retry_TTrace_1797854337.json", _TETrace)

=============================================================================

 Note that you can extract this module `geocoder_retry_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `geocoder_retry_TEExpression.tla` file takes precedence 
  over the module `geocoder_retry_TEExpression` below).

---- MODULE geocoder_retry_TEExpression ----
EXTENDS Sequences, TLCExt, geocoder_retry, Toolbox, Naturals, TLC

expression == 
    [
        \* To hide variables of the `geocoder_retry` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        result |-> result
        ,retryCount |-> retryCount
        ,attempt |-> attempt
        ,lastError |-> lastError
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_resultUnchanged |-> result = result'
        
        \* Format the `result` variable as Json value.
        \* ,_resultJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(result)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_resultModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].result # _TETrace[s-1].result
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE geocoder_retry_TETrace ----
\*EXTENDS IOUtils, geocoder_retry, TLC
\*
\*trace == IODeserialize("geocoder_retry_TTrace_1797854337.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE geocoder_retry_TETrace ----
EXTENDS geocoder_retry, TLC

trace == 
    <<
    ([result |-> "pending",lastError |-> "None",retryCount |-> 0,attempt |-> 0]),
    ([result |-> "pending",lastError |-> "UpstreamTransient",retryCount |-> 1,attempt |-> 1]),
    ([result |-> "unavailable",lastError |-> "ResponseDrift",retryCount |-> 1,attempt |-> 1])
    >>
----


=============================================================================

---- CONFIG geocoder_retry_TTrace_1797854337 ----
CONSTANTS
    MaxRetries = 4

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
\* Generated on Mon Dec 21 12:58:57 GMT+1 2026